<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\EditBook;

use Padosoft\OpenApi\Http\Answer;
use Padosoft\OpenApi\Http\Reply;
use Padosoft\OpenApi\Tests\Fixtures\Generated\Schemas\Book;

final readonly class EditBookReply implements Reply
{
    private function __construct(private Answer $answer) {}

    public static function ok(Book $book): self
    {
        return new self(Answer::json(200, $book)->withRevision($book->revision));
    }

    public function answer(): Answer
    {
        return $this->answer;
    }
}
