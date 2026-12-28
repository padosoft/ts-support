<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\DeleteBook;

use Padosoft\OpenApi\Http\Answer;
use Padosoft\OpenApi\Http\Reply;

final readonly class DeleteBookReply implements Reply
{
    private function __construct(private Answer $answer) {}

    public static function noContent(): self
    {
        return new self(Answer::noContent());
    }

    public function answer(): Answer
    {
        return $this->answer;
    }
}
