<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\CreateBook;

use Padosoft\OpenApi\Http\Answer;
use Padosoft\OpenApi\Http\Reply;
use Padosoft\OpenApi\Tests\Fixtures\Generated\Schemas\Book;

final readonly class CreateBookReply implements Reply
{
    private function __construct(private Answer $answer) {}

    public static function created(Book $book, string $location): self
    {
        return new self(Answer::json(201, $book)->withRevision($book->revision)->withLocation($location));
    }

    public function answer(): Answer
    {
        return $this->answer;
    }
}
