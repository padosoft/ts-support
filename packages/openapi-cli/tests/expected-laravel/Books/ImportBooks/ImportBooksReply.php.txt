<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\ImportBooks;

use Padosoft\OpenApi\Http\Answer;
use Padosoft\OpenApi\Http\Reply;
use Padosoft\OpenApi\Operations\Operation;

final readonly class ImportBooksReply implements Reply
{
    private function __construct(private Answer $answer) {}

    public static function accepted(Operation $operation): self
    {
        return new self(Answer::operation($operation));
    }

    public function answer(): Answer
    {
        return $this->answer;
    }
}
